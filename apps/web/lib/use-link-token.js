'use client';
// Reads a one-time link token from the part of the address after "#" (staff activation and password reset links). A browser never sends that
// part to a server, so the token is in no access log and no Referer. Both pages share this so the careful bits live in one place:
//  - "#token=…" is taken out of the address bar and the history entry whether or not it was usable;
//  - a link pasted into a tab that already shows the page changes only the "#" part and does not reload it, so a "hashchange" is heard too;
//  - any other "#" (the links in a list of problems point at fields) is left alone and does not touch the form.
import { useEffect, useRef } from 'react';

/**
 * `read(hash)` gives the token or ''. `onToken(token)` is called for every usable link seen; `onNone()` when the address holds none.
 * Both may change on every render; the latest ones are used.
 */
export function useLinkToken(read, { onToken, onNone }) {
  const latest = useRef({ onToken, onNone });
  useEffect(() => {
    latest.current = { onToken, onNone };
  });
  useEffect(() => {
    function take() {
      const found = read(window.location.hash);
      if (/^#token=/.test(window.location.hash)) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      if (found) latest.current.onToken(found);
      else latest.current.onNone();
    }
    take();
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, [read]);
}
