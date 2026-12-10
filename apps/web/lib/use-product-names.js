'use client';
// Loads the product catalogue once (100 a page, at most 10 pages) so stock screens can show names instead of ids. If the catalogue
// cannot be read, the screens still work and show ids; `complete` tells them whether every product was fetched.
import { useEffect, useState } from 'react';
import { apiGet, query } from './api-client.js';
import { indexProducts } from './product-names.js';

const PAGE = 100;
const MAX_PAGES = 10;

export function useProductNames() {
  const [state, setState] = useState({ index: indexProducts([]), ready: false, complete: false });
  useEffect(() => {
    let live = true;
    (async () => {
      const items = [];
      let cursor;
      let complete = false;
      for (let i = 0; i < MAX_PAGES; i += 1) {
        const res = await apiGet(`/admin/catalogue/products${query({ limit: PAGE, cursor })}`);
        if (!res.ok) break;
        items.push(...(res.page?.items ?? []));
        cursor = res.page?.nextCursor;
        if (!cursor) {
          complete = true;
          break;
        }
      }
      if (live) setState({ index: indexProducts(items), ready: true, complete });
    })();
    return () => {
      live = false;
    };
  }, []);
  return state;
}
