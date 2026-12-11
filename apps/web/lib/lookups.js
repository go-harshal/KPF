// Reading a whole short list (products, PIN codes, pricing classes, customers) for a drop-down or a tick list.
import { apiGet, query } from './api-client.js';

export const LOOKUP_PAGE = 100;
export const LOOKUP_PAGES = 5;

/** Every page of a short list, up to LOOKUP_PAGES pages of LOOKUP_PAGE. `truncated` says there was more than that. */
export async function loadAll(path, params = {}) {
  let cursor;
  const items = [];
  for (let i = 0; i < LOOKUP_PAGES; i++) {
    const res = await apiGet(`${path}${query({ ...params, limit: LOOKUP_PAGE, cursor })}`);
    if (!res.ok) return { ok: false, items, truncated: false };
    items.push(...(res.page?.items ?? []));
    cursor = res.page?.nextCursor;
    if (!cursor) return { ok: true, items, truncated: false };
  }
  return { ok: true, items, truncated: true };
}
